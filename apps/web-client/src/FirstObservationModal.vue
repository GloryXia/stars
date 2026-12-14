<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Exposure } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import type {
  PredecessorDecision,
  PredecessorEvaluation,
  PredecessorScenario,
} from './predecessor-mission.js';

const props = defineProps<{
  open: boolean;
  scenario?: PredecessorScenario;
  evaluation?: PredecessorEvaluation;
  isSignedIn: boolean;
  locale: Locale;
  t: (key: TranslationKey) => string;
}>();

const emit = defineEmits<{
  close: [];
  submit: [decision: PredecessorDecision];
  openRegister: [];
}>();

const mode = ref<'predict_window' | 'insufficient_evidence_dust'>('predict_window');
const trialPeriod = ref(1.0);
const predictedCenter = ref(2.95);
const hoveredSample = ref<Exposure | null>(null);

watch(
  () => props.scenario,
  sc => {
    if (!sc) return;
    // Start the ruler slightly offset so the player actively aligns Dip 1 & Dip 2 themselves
    trialPeriod.value = Number(Math.max(0.75, Math.min(1.28, sc.apparent_interval_yr * 0.92)).toFixed(2));
    predictedCenter.value = Number(
      Math.max(
        sc.archive_end_year + sc.window_half_width_yr,
        Math.min(sc.horizon_end_year - sc.window_half_width_yr, 2.95),
      ).toFixed(2),
    );
    hoveredSample.value = null;
  },
  { immediate: true },
);

const W = 620;
const H = 196;
const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 26;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

const minT = 0;
const maxT = computed(() => props.scenario?.horizon_end_year ?? 3.65);

function xOf(year: number): number {
  const span = Math.max(0.1, maxT.value - minT);
  return PAD_L + ((year - minT) / span) * PLOT_W;
}

function yearFromSvgX(px: number): number {
  const span = Math.max(0.1, maxT.value - minT);
  const clamped = Math.max(PAD_L, Math.min(W - PAD_R, px));
  return minT + ((clamped - PAD_L) / PLOT_W) * span;
}

const displayedSamples = computed(() => {
  const sc = props.scenario;
  if (!sc) return [];
  return props.evaluation ? [...sc.archive_samples, ...props.evaluation.revealed_samples] : sc.archive_samples;
});

const fluxBounds = computed(() => {
  const sc = props.scenario;
  if (!sc || !displayedSamples.value.length) return { lo: 0.96, hi: 1.01 };
  const rels = displayedSamples.value.map(s => s.optical / sc.baseline_flux);
  const sigRel = sc.sigma / sc.baseline_flux;
  const lo = Math.min(0.962, ...rels.map(r => r - sigRel * 1.4));
  const hi = Math.max(1.008, ...rels.map(r => r + sigRel * 1.4));
  return { lo, hi };
});

function yOfRel(relFlux: number): number {
  const { lo, hi } = fluxBounds.value;
  const norm = (hi - relFlux) / Math.max(1e-5, hi - lo);
  return PAD_T + Math.max(0, Math.min(1, norm)) * PLOT_H;
}

const plottedPoints = computed(() => {
  const sc = props.scenario;
  if (!sc) return [];
  const { lo, hi } = fluxBounds.value;
  const span = Math.max(1e-5, hi - lo);
  return displayedSamples.value.map(sample => {
    const rel = sample.optical / sc.baseline_flux;
    const errH = ((sample.sigma / sc.baseline_flux) / span) * PLOT_H;
    return {
      sample,
      rel,
      isFollowup: sample.sample_year > sc.archive_end_year,
      x: xOf(sample.sample_year),
      y: yOfRel(rel),
      errTop: Math.max(PAD_T, yOfRel(rel) - errH),
      errBot: Math.min(H - PAD_B, yOfRel(rel) + errH),
    };
  });
});

const rulerTicks = computed(() => {
  const sc = props.scenario;
  if (!sc) return [];
  const anchor = sc.dip1_year;
  const out: { label: string; year: number; x: number }[] = [];
  for (let k = 0; k <= 3; k++) {
    const yr = anchor + k * trialPeriod.value;
    if (yr >= minT && yr <= maxT.value) {
      out.push({ label: `t₁+${k}ΔP`, year: yr, x: xOf(yr) });
    }
  }
  return out;
});

const windowRect = computed(() => {
  const sc = props.scenario;
  if (!sc || mode.value !== 'predict_window') return null;
  const half = sc.window_half_width_yr;
  const start = Math.max(sc.archive_end_year, predictedCenter.value - half);
  const end = Math.min(sc.horizon_end_year, predictedCenter.value + half);
  const x = xOf(start);
  return { x, width: Math.max(2, xOf(end) - x), centerX: xOf(predictedCenter.value), start, end };
});

function snapToRuler() {
  const sc = props.scenario;
  if (!sc) return;
  const projected = sc.dip1_year + 2 * trialPeriod.value;
  const minC = sc.archive_end_year + sc.window_half_width_yr;
  const maxC = sc.horizon_end_year - sc.window_half_width_yr;
  predictedCenter.value = Number(Math.max(minC, Math.min(maxC, projected)).toFixed(2));
  mode.value = 'predict_window';
}

function onPlotClick(event: MouseEvent) {
  const sc = props.scenario;
  if (!sc || props.evaluation) return;
  const svg = event.currentTarget as SVGSVGElement | null;
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return;
  const svgX = ((event.clientX - rect.left) / rect.width) * W;
  const clickedYr = yearFromSvgX(svgX);
  if (clickedYr < sc.archive_end_year) return;
  const minC = sc.archive_end_year + sc.window_half_width_yr;
  const maxC = sc.horizon_end_year - sc.window_half_width_yr;
  predictedCenter.value = Number(Math.max(minC, Math.min(maxC, clickedYr)).toFixed(2));
  mode.value = 'predict_window';
}

function submitDecision() {
  if (!props.scenario || props.evaluation) return;
  if (mode.value === 'insufficient_evidence_dust') {
    emit('submit', { kind: 'insufficient_evidence_dust' });
  } else {
    emit('submit', { kind: 'predict_window', center_year: predictedCenter.value });
  }
}

const resultMessageKey = computed<TranslationKey | undefined>(() => {
  const ev = props.evaluation;
  if (!ev) return undefined;
  switch (ev.outcome) {
    case 'transit_confirmed':
      return 'firstObsResultTransitHit';
    case 'dust_falsified_correctly':
      return 'firstObsResultDustHit';
    case 'dust_false_positive_caught':
      return 'firstObsResultDustCaught';
    case 'window_missed':
      return 'firstObsResultMissed';
  }
});

const xAxisTicks = [0.0, 0.6, 1.2, 1.8, 2.4, 3.0, 3.6];
</script>

<template>
  <Transition name="veil-fade">
    <div v-if="open && scenario" class="first-obs-backdrop" role="dialog" aria-modal="true" aria-labelledby="first-obs-title">
      <div class="first-obs-card">
        <header class="first-obs-head">
          <div>
            <span class="first-obs-badge">{{ t('firstObsBadge') }}</span>
            <h2 id="first-obs-title">{{ t('firstObsTitle') }}</h2>
          </div>
          <button type="button" class="icon-close" :aria-label="t('close')" @click="emit('close')">×</button>
        </header>

        <p class="first-obs-lead">{{ t('firstObsLead') }}</p>

        <div class="first-obs-target-bar">
          <span>
            <strong>{{ scenario.target.label }} · {{ scenario.target.spectral_type }}</strong>
            ({{ scenario.distance_ly.toFixed(2) }} LY)
          </span>
          <span class="first-obs-delay">
            {{ t('firstObsLightDelayNote') }} {{ scenario.distance_ly.toFixed(2) }} {{ t('simYearUnit') }}
          </span>
        </div>

        <!-- Interactive SVG Light-Curve Workbench -->
        <div class="first-obs-chart-wrap">
          <svg
            class="first-obs-svg"
            :viewBox="`0 0 ${W} ${H}`"
            role="img"
            :aria-label="t('firstObsTitle')"
            @click="onPlotClick"
          >
            <!-- Future Prediction Zone Shading (T+ 2.40 -> T+ 3.65) -->
            <rect
              :x="xOf(scenario.archive_end_year)"
              :y="PAD_T"
              :width="W - PAD_R - xOf(scenario.archive_end_year)"
              :height="PLOT_H"
              fill="rgba(111, 227, 255, 0.04)"
            />

            <!-- Baseline 100% Flux Reference -->
            <line
              :x1="PAD_L"
              :x2="W - PAD_R"
              :y1="yOfRel(1.0)"
              :y2="yOfRel(1.0)"
              stroke="rgba(234, 242, 255, 0.16)"
              stroke-dasharray="3 3"
            />
            <line
              :x1="PAD_L"
              :x2="W - PAD_R"
              :y1="yOfRel(0.98)"
              :y2="yOfRel(0.98)"
              stroke="rgba(234, 242, 255, 0.08)"
              stroke-dasharray="2 4"
            />
            <text :x="PAD_L - 6" :y="yOfRel(1.0) + 3" text-anchor="end" class="axis-txt">1.00</text>
            <text :x="PAD_L - 6" :y="yOfRel(0.98) + 3" text-anchor="end" class="axis-txt">0.98</text>

            <!-- Handover Boundary Line (T+ 2.40 YR) -->
            <line
              :x1="xOf(scenario.archive_end_year)"
              :x2="xOf(scenario.archive_end_year)"
              :y1="PAD_T"
              :y2="H - PAD_B"
              stroke="rgba(229, 184, 105, 0.55)"
              stroke-width="1.2"
              stroke-dasharray="4 3"
            />
            <text :x="xOf(scenario.archive_end_year) - 5" :y="PAD_T + 10" text-anchor="end" class="boundary-txt">
              T+{{ scenario.archive_end_year.toFixed(1) }}
            </text>

            <!-- Trial Period Ruler Markers (t1 + k * dP) -->
            <g v-for="tick in rulerTicks" :key="tick.label">
              <line
                :x1="tick.x"
                :x2="tick.x"
                :y1="PAD_T"
                :y2="H - PAD_B"
                stroke="rgba(176, 140, 242, 0.35)"
                stroke-width="1"
                stroke-dasharray="2 3"
              />
              <text :x="tick.x" :y="H - PAD_B - 4" text-anchor="middle" class="ruler-txt">▼</text>
            </g>

            <!-- Scheduled Narrow Telescope Window Band -->
            <g v-if="windowRect">
              <rect
                :x="windowRect.x"
                :y="PAD_T"
                :width="windowRect.width"
                :height="PLOT_H"
                fill="rgba(111, 227, 255, 0.15)"
                stroke="rgba(111, 227, 255, 0.65)"
                stroke-width="1"
              />
              <line
                :x1="windowRect.centerX"
                :x2="windowRect.centerX"
                :y1="PAD_T"
                :y2="H - PAD_B"
                stroke="#6FE3FF"
                stroke-width="1.3"
              />
            </g>

            <!-- True 3rd Transit Marker (shown after submission if periodic) -->
            <line
              v-if="evaluation && scenario.truth_kind === 'periodic_transit'"
              :x1="xOf(scenario.expected_third_year)"
              :x2="xOf(scenario.expected_third_year)"
              :y1="PAD_T"
              :y2="H - PAD_B"
              stroke="#6BD19C"
              stroke-width="1.3"
              stroke-dasharray="3 2"
            />

            <!-- Photometry Error Bars & Data Points -->
            <g
              v-for="(pt, idx) in plottedPoints"
              :key="idx"
              class="sample-pt"
              @mouseenter="hoveredSample = pt.sample"
              @mouseleave="hoveredSample = null"
            >
              <line
                :x1="pt.x"
                :x2="pt.x"
                :y1="pt.errTop"
                :y2="pt.errBot"
                :stroke="pt.isFollowup ? '#6BD19C' : 'rgba(234, 242, 255, 0.45)'"
                stroke-width="1"
              />
              <circle
                :cx="pt.x"
                :cy="pt.y"
                :r="pt.isFollowup ? 2.6 : 2.3"
                :fill="pt.isFollowup ? '#6BD19C' : '#EAF2FF'"
              />
            </g>

            <!-- X Axis Ticks -->
            <line :x1="PAD_L" :x2="W - PAD_R" :y1="H - PAD_B" :y2="H - PAD_B" stroke="rgba(234, 242, 255, 0.22)" />
            <g v-for="xt in xAxisTicks" :key="xt">
              <line :x1="xOf(xt)" :x2="xOf(xt)" :y1="H - PAD_B" :y2="H - PAD_B + 4" stroke="rgba(234, 242, 255, 0.3)" />
              <text :x="xOf(xt)" :y="H - 7" text-anchor="middle" class="axis-txt">T+{{ xt.toFixed(1) }}</text>
            </g>
          </svg>

          <div class="first-obs-readout">
            <template v-if="hoveredSample">
              <span>{{ t('swSampleYear') }}: T+{{ hoveredSample.sample_year.toFixed(2) }}</span>
              <span>{{ t('swSourceYear') }}: {{ hoveredSample.source_year.toFixed(2) }}</span>
              <span>
                {{ t('swOptical') }}:
                {{ (hoveredSample.optical / scenario.baseline_flux).toFixed(4) }} ±
                {{ (hoveredSample.sigma / scenario.baseline_flux).toFixed(4) }}
              </span>
            </template>
            <template v-else>
              <span>
                {{
                  locale === 'zh-CN'
                    ? '提示：拖动周期标尺比对前两次变暗间距，或直接点击右侧未来区域放置窄窗'
                    : 'Tip: Drag the period ruler to align the two dips, or click the future zone on the right to place your window'
                }}
              </span>
            </template>
          </div>
        </div>

        <!-- Pre-submission Controls -->
        <div v-if="!evaluation" class="first-obs-controls">
          <div class="ruler-row">
            <label class="ctrl-field">
              <span>{{ t('firstObsRulerLabel') }}: <strong>{{ trialPeriod.toFixed(2) }}</strong></span>
              <input v-model.number="trialPeriod" type="range" min="0.72" max="1.28" step="0.01" />
            </label>
            <button type="button" class="btn-xs" @click="snapToRuler">{{ t('firstObsSnapBtn') }}</button>
          </div>

          <div class="decision-modes" role="radiogroup" :aria-label="t('firstObsTitle')">
            <button
              id="first-obs-mode-predict"
              type="button"
              role="radio"
              class="mode-option"
              :aria-checked="mode === 'predict_window'"
              @click="mode = 'predict_window'"
            >
              <span>{{ t('firstObsModePredict') }}</span>
              <strong v-if="windowRect">
                T+{{ windowRect.start.toFixed(2) }} – {{ windowRect.end.toFixed(2) }}
              </strong>
            </button>

            <label v-if="mode === 'predict_window'" class="ctrl-field">
              <span>{{ t('firstObsWindowLabel') }}: <strong>T+{{ predictedCenter.toFixed(2) }}</strong></span>
              <input
                id="first-obs-window-slider"
                v-model.number="predictedCenter"
                type="range"
                :min="Number((scenario.archive_end_year + scenario.window_half_width_yr).toFixed(2))"
                :max="Number((scenario.horizon_end_year - scenario.window_half_width_yr).toFixed(2))"
                step="0.01"
              />
            </label>

            <button
              id="first-obs-mode-dust"
              type="button"
              role="radio"
              class="mode-option"
              :aria-checked="mode === 'insufficient_evidence_dust'"
              @click="mode = 'insufficient_evidence_dust'"
            >
              <span>{{ t('firstObsModeDust') }}</span>
            </button>
          </div>

          <div class="first-obs-actions">
            <button id="first-obs-submit" type="button" class="primary" @click="submitDecision">
              {{ t('firstObsSubmit') }}
            </button>
            <button id="first-obs-defer" type="button" @click="emit('close')">
              {{ t('firstObsDefer') }}
            </button>
          </div>
        </div>

        <!-- Post-submission Debrief & Inheritance -->
        <div v-else class="first-obs-result" :data-accurate="evaluation.accurate">
          <p class="result-headline">{{ resultMessageKey ? t(resultMessageKey) : '' }}</p>
          <p class="result-reward">
            {{ t('firstObsRewardNote') }} <strong>+{{ evaluation.bonus_info_points.toFixed(1) }}</strong>
          </p>
          <div class="first-obs-actions">
            <button id="first-obs-continue" type="button" class="primary" @click="emit('close')">
              {{ t('firstObsContinue') }}
            </button>
            <button v-if="!isSignedIn" id="first-obs-register" type="button" @click="emit('openRegister')">
              {{ t('firstObsRegisterCta') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.first-obs-backdrop {
  position: fixed;
  inset: 0;
  z-index: 85;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(5, 9, 15, 0.76);
  backdrop-filter: blur(6px);
}
.first-obs-card {
  width: min(680px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: 20px 22px;
  border-radius: 10px;
  border: 1px solid rgba(234, 242, 255, 0.16);
  background: linear-gradient(180deg, rgba(13, 20, 31, 0.97), rgba(8, 13, 21, 0.98));
  color: #eaf2ff;
  display: grid;
  gap: 12px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
}
.first-obs-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.first-obs-badge {
  display: inline-block;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: #6fe3ff;
  margin-bottom: 4px;
}
.first-obs-head h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
}
.first-obs-lead {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: rgba(234, 242, 255, 0.82);
}
.first-obs-target-bar {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.04);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.first-obs-delay {
  color: #e5b869;
}
.first-obs-chart-wrap {
  border: 1px solid rgba(234, 242, 255, 0.12);
  border-radius: 8px;
  background: #080e17;
  padding: 8px 10px 6px;
  display: grid;
  gap: 4px;
}
.first-obs-svg {
  width: 100%;
  height: auto;
  cursor: crosshair;
  user-select: none;
}
.axis-txt {
  fill: rgba(234, 242, 255, 0.52);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.boundary-txt {
  fill: #e5b869;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.ruler-txt {
  fill: rgba(176, 140, 242, 0.85);
  font-size: 9px;
}
.first-obs-readout {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 11.5px;
  color: rgba(234, 242, 255, 0.72);
  font-variant-numeric: tabular-nums;
  min-height: 18px;
}
.first-obs-controls {
  display: grid;
  gap: 10px;
}
.ruler-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}
.ctrl-field {
  flex: 1;
  display: grid;
  gap: 4px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.ctrl-field input[type='range'] {
  width: 100%;
}
.decision-modes {
  display: grid;
  gap: 7px;
}
.mode-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 11px;
  border-radius: 6px;
  border: 1px solid rgba(234, 242, 255, 0.14);
  background: rgba(255, 255, 255, 0.03);
  color: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}
.mode-option[aria-checked='true'] {
  border-color: #6fe3ff;
  background: rgba(111, 227, 255, 0.1);
}
.first-obs-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 2px;
}
.first-obs-result {
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid rgba(111, 227, 255, 0.3);
  background: rgba(111, 227, 255, 0.07);
  display: grid;
  gap: 8px;
}
.first-obs-result[data-accurate='true'] {
  border-color: rgba(107, 209, 156, 0.5);
  background: rgba(107, 209, 156, 0.09);
}
.result-headline {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}
.result-reward {
  margin: 0;
  font-size: 12.5px;
  color: rgba(234, 242, 255, 0.85);
}
</style>
