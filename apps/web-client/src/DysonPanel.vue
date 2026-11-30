<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  SIM_SECONDS_PER_YEAR,
  directionFromAngles,
  dysonPlanSchema,
  HOURS_PER_SIM_YEAR,
  campaignPlanSchema,
  measuredPeriod,
  orbitalPeriod,
  orbitalThermalBounds,
  radiatorAreaRatio,
  swarmOutput,
  directionalSignature,
  type PublicCatalog,
  type DysonPlan,
  type DysonBatch,
  type SeatCommandEnvelope,
  type SeatViewProjection,
} from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import { UiField, UiSelect, type UiSelectOption } from './ui/index.js';

const props = defineProps<{
  mode: 'build' | 'observe';
  catalog: PublicCatalog;
  view: SeatViewProjection;
  writable: boolean;
  send: (action: SeatCommandEnvelope['action']) => Promise<boolean>;
  t: (key: TranslationKey) => string;
}>();
const data = computed(() => props.view['self.dyson']!);
const core = computed(() => props.view['self.telemetry'].core_node_id ?? 'A');
const home = computed(() => props.catalog.find((s) => s.catalog_id === core.value));
const year = computed(() => props.view.t_sim_s / SIM_SECONDS_PER_YEAR);
const plan = reactive<DysonPlan>({
  mass_t: 15,
  radius_au: 1,
  pole_lon: 0,
  pole_lat: 90,
  phase_deg: 0,
  layout: 'pair',
  radiator_share: 0.25,
  temperature_k: 300,
  vent_lon: 0,
  vent_lat: 0,
});
const refit = ref(-1);
const batches = computed(() =>
  data.value.batches
    .map((batch, index) => ({ batch, index }))
    .filter((b) => b.batch.host === core.value && b.batch.end_year === undefined),
);
function loadBatch() {
  const old = data.value.batches[refit.value];
  if (old) Object.assign(plan, old.plan);
}
const inputs = [
  ['mass_t', 'swMass', 0.1, 1000],
  ['radius_au', 'swRadius', 0.25, 8],
  ['pole_lon', 'swPoleLon', 0, 360],
  ['pole_lat', 'swPoleLat', -90, 90],
  ['phase_deg', 'swPhase', 0, 360],
  ['radiator_share', 'swShare', 0.01, 0.99],
  ['temperature_k', 'swTemp', 40, 600],
  ['vent_lon', 'swVentLon', 0, 360],
  ['vent_lat', 'swVentLat', -90, 90],
] as const;
const longitude = ref(0),
  latitude = ref(0);
const preview = computed(() => {
  const config = dysonPlanSchema.safeParse(plan);
  if (
    !config.success ||
    !home.value ||
    !Number.isFinite(longitude.value) ||
    !Number.isFinite(latitude.value) ||
    longitude.value < 0 ||
    longitude.value > 360 ||
    Math.abs(latitude.value) > 90
  )
    return;
  const draft: DysonBatch = {
    plan: config.data,
    host: core.value,
    spectral_type: home.value.spectral_type,
    online_year: year.value,
  };
  const existing = batches.value.filter((entry) => entry.index !== refit.value).map((entry) => entry.batch);
  const forecast = [...existing, draft];
  const period = orbitalPeriod(draft.plan, draft.spectral_type);
  const direction = directionFromAngles(longitude.value, latitude.value);
  const signal = directionalSignature(forecast, direction);
  const curve = Array.from({ length: 145 }, (_, i) => signal(year.value + (period * i) / 144));
  const minimum = Math.min(...curve.map((s) => s.optical));
  const floor = Math.min(0.999, minimum);
  return {
    ...swarmOutput(forecast),
    period,
    minimum,
    mid: curve[0]!.mid,
    far: curve[0]!.far,
    path: curve.map((s, i) => `${(i * 300) / 144},${4 + ((1 - s.optical) / (1 - floor)) * 56}`).join(' '),
  };
});
const hasOrbitalIndustry = computed(() => (props.view['self.telemetry'].n_worlds ?? 1) >= 2);
const thermal = computed(() =>
  home.value && Number.isFinite(plan.radius_au) && plan.radius_au > 0
    ? orbitalThermalBounds(plan.radius_au, home.value.spectral_type)
    : undefined,
);
const orbitTooHot = computed(() => !!thermal.value && plan.radius_au < thermal.value.min_orbit_au);
const radiatorTooCold = computed(() => !!thermal.value && plan.temperature_k < thermal.value.min_radiator_k);
const areaRatio = computed(() =>
  thermal.value && Number.isFinite(plan.temperature_k) && plan.temperature_k > 0
    ? radiatorAreaRatio(thermal.value.irradiance_w_m2, plan.temperature_k)
    : undefined,
);
async function decommission(batchIndex: number) {
  await props.send({ type: 'decommission_dyson_batch', batch_index: batchIndex });
  if (refit.value === batchIndex) refit.value = -1;
}
async function build() {
  if (
    preview.value &&
    hasOrbitalIndustry.value &&
    !orbitTooHot.value &&
    !radiatorTooCold.value &&
    (await props.send({
      type: 'build_dyson_batch',
      plan: { ...plan },
      ...(refit.value >= 0 && { replace_index: refit.value }),
    }))
  )
    refit.value = -1;
}
const station = ref(core.value),
  target = ref(''),
  interval = ref(0.05),
  count = ref(48);
const band = ref<'optical' | 'mid' | 'far' | 'spectrum'>('optical');
const inHours = ref(false);
const firstHours = ref<number | ''>('');
function changeCadenceUnit() {
  interval.value = inHours.value ? interval.value / HOURS_PER_SIM_YEAR : interval.value * HOURS_PER_SIM_YEAR;
  inHours.value = !inHours.value;
}
const level = computed(() => props.view['self.telemetry'].tech_levels_5.obs);
const journalStations = computed(() => [
  ...new Set([...data.value.stations, ...data.value.samples.map((s) => s.station)]),
]);
const galacticSurvey = computed(() => data.value.galactic_survey);
const currentTargets = computed(() =>
  [
    ...props.catalog,
    ...(data.value.fields ?? []),
    ...(galacticSurvey.value?.candidates ?? []),
  ].filter((s) => s.catalog_id !== station.value),
);
const formatScreened = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}×10⁹`
    : n >= 1e6 ? `${(n / 1e6).toFixed(2)}×10⁶`
      : n >= 1e4 ? `${(n / 1e4).toFixed(1)}×10⁴`
        : n.toLocaleString();
const formatFov = (deg2: number) => (deg2 < 0.01 ? deg2.toExponential(2) : deg2.toPrecision(4));
const targets = computed(() => {
  const entries = new Map(currentTargets.value.map((s) => [s.catalog_id, s.label]));
  for (const s of data.value.samples)
    if (s.station === station.value && !entries.has(s.target)) entries.set(s.target, s.target);
  return [...entries].map(([catalog_id, label]) => ({ catalog_id, label }));
});
watch(
  journalStations,
  (ids) => {
    if (!ids.includes(station.value)) station.value = core.value;
  },
  { immediate: true },
);
watch(
  targets,
  (stars) => {
    if (!stars.some((s) => s.catalog_id === target.value)) target.value = stars[0]?.catalog_id ?? '';
  },
  { immediate: true },
);
const campaign = computed(() =>
  campaignPlanSchema.safeParse({
    station: station.value,
    target: target.value,
    interval_years: inHours.value ? interval.value / HOURS_PER_SIM_YEAR : interval.value,
    ...(firstHours.value !== '' && { first_sample_years: firstHours.value / HOURS_PER_SIM_YEAR }),
    count: count.value,
    band: band.value,
  }),
);
function observe() {
  if (campaign.value.success) void props.send({ type: 'observe_star', ...campaign.value.data });
}
const samples = computed(() =>
  data.value.samples.filter((p) => p.station === station.value && p.target === target.value),
);
const hasSpectrum = computed(() => samples.value.some((s) => s.spectrum !== undefined));
const period = computed(() => measuredPeriod(samples.value));
const dots = computed(() => {
  const s = samples.value;
  if (!s.length) return [];
  const lo = Math.min(...s.map((v) => v.optical - v.sigma)),
    hi = Math.max(...s.map((v) => v.optical + v.sigma));
  const first = s[0]!.source_year,
    last = s[s.length - 1]!.source_year;
  return s.map((v) => ({
    x: 5 + (290 * (v.source_year - first)) / (last - first || 1),
    y: 4 + (52 * (hi - v.optical)) / (hi - lo || 1),
    err: (52 * v.sigma) / (hi - lo || 1),
  }));
});
const format = (n: number) => n.toPrecision(4);

const refitOptions = computed<UiSelectOption<number>[]>(() => [
  { value: -1, label: props.t('swNew') },
  ...batches.value.map(entry => ({
    value: entry.index,
    label: `${props.t('swRefit')} #${entry.index + 1}`,
    meta: `${entry.batch.plan.mass_t} t`,
  })),
]);
const layoutOptions = computed<UiSelectOption<DysonPlan['layout']>[]>(() =>
  (['ring', 'clump', 'pair'] as const).map(k => ({ value: k, label: props.t(k) })),
);
const stationOptions = computed<UiSelectOption<string>[]>(() =>
  journalStations.value.map(id => ({ value: id, label: id })),
);
const targetOptions = computed<UiSelectOption<string>[]>(() =>
  targets.value.map(s => ({ value: s.catalog_id, label: s.label })),
);
const bandOptions = computed<UiSelectOption<'optical' | 'mid' | 'far' | 'spectrum'>[]>(() => [
  { value: 'optical', label: props.t('swOptical'), meta: 'Lv.1' },
  { value: 'mid', label: '+ 12 μm', meta: 'Lv.2', disabled: level.value < 2 },
  { value: 'spectrum', label: props.t('transmissionSpectrum'), meta: 'Lv.3', disabled: level.value < 3 },
  { value: 'far', label: '+ 70 μm', meta: 'Lv.3', disabled: level.value < 3 },
]);
</script>

<template>
  <section class="survey swarm-panel">
    <template v-if="mode === 'build'">
      <h2>{{ t('swBuild') }} · {{ core }}</h2>
      <p>{{ t('swInstalled') }} {{ batches.length }} · {{ t('swPower') }} {{ format(data.power) }}</p>
      <UiField :label="t('swProject')">
        <UiSelect v-model="refit" :label="t('swProject')" :options="refitOptions" @change="loadBatch" />
      </UiField>
      <UiField :label="t('swLayout')">
        <UiSelect v-model="plan.layout" :label="t('swLayout')" :options="layoutOptions" />
      </UiField>
      <div class="swarm-fields">
        <label v-for="[key, label, min, max] in inputs" :key="key"
          >{{ t(label) }}
          <input v-model.number="plan[key]" type="number" step="any" :min="min" :max="max" />
        </label>
      </div>
      <fieldset>
        <legend>{{ t('swPreview') }}</legend>
        <div class="swarm-fields">
          <label>{{ t('swSightLon') }}<input v-model.number="longitude" type="number" min="0" max="360" /></label>
          <label>{{ t('swSightLat') }}<input v-model.number="latitude" type="number" min="-90" max="90" /></label>
        </div>
        <template v-if="preview">
          <p>
            {{ t('swCapture') }} {{ (100 * preview.capture).toFixed(3) }}% · {{ t('swPower') }}
            {{ format(preview.power) }}
          </p>
          <svg viewBox="0 0 300 64" role="img" :aria-label="t('swCurve')">
            <polyline :points="preview.path" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
          <p>
            {{ t('swCurve') }} · 0–{{ format(preview.period) }} {{ t('simulationYears') }} · {{ t('swMinimum') }}
            {{ (100 * preview.minimum).toFixed(2) }}%
          </p>
          <p>{{ t('swHeat') }} · 12 μm {{ format(preview.mid) }} · 70 μm {{ format(preview.far) }}</p>
          <p v-if="thermal" class="gal-summary">
            {{ t('swThermalBounds') }} {{ thermal.t_bb_k.toFixed(1) }} K ·
            {{ t('swMinRadiator') }} {{ thermal.min_radiator_k }} K ·
            {{ t('swMinOrbit') }} {{ thermal.min_orbit_au }} AU
            <template v-if="areaRatio !== undefined"> · A_rad/A_col {{ areaRatio < 1000 ? areaRatio.toFixed(2) : areaRatio.toExponential(2) }}</template>
          </p>
        </template>
      </fieldset>
      <p v-if="!hasOrbitalIndustry" class="warn-line">{{ t('swNeedOrbitalIndustry') }}</p>
      <p v-else-if="orbitTooHot" class="warn-line">{{ t('swOrbitTooHot') }}</p>
      <p v-else-if="radiatorTooCold" class="warn-line">{{ t('swRadiatorTooCold') }}</p>
      <button
        type="button"
        :disabled="!writable || !preview || !hasOrbitalIndustry || orbitTooHot || radiatorTooCold || view['self.telemetry'].build_queue.length >= 5"
        @click="build"
      >
        {{ t('swEnqueue') }}
      </button>
      <fieldset v-if="batches.length" class="gal-survey">
        <legend>{{ t('swActiveBatches') }}</legend>
        <ul class="gal-list">
          <li v-for="entry in batches" :key="entry.index">
            <div class="gal-item-meta">
              <strong>#{{ entry.index + 1 }} · {{ t(entry.batch.plan.layout) }} · {{ entry.batch.plan.mass_t }} t</strong>
              <span>{{ entry.batch.plan.radius_au }} AU · {{ entry.batch.plan.temperature_k }} K</span>
            </div>
            <button type="button" :disabled="!writable" @click="decommission(entry.index)">{{ t('swDecommission') }}</button>
          </li>
        </ul>
      </fieldset>
    </template>
    <template v-else>
      <h2>{{ t('swObserve') }}</h2>
      <div class="swarm-fields">
        <UiField :label="t('swStation')">
          <UiSelect v-model="station" :label="t('swStation')" :options="stationOptions" size="sm" />
        </UiField>
        <UiField :label="t('swTarget')">
          <UiSelect v-model="target" :label="t('swTarget')" :options="targetOptions" size="sm" />
        </UiField>
        <UiField :label="t('swBand')">
          <UiSelect v-model="band" :label="t('swBand')" :options="bandOptions" size="sm" />
        </UiField>
        <label
          >{{ t(inHours ? 'transitHourCadence' : 'swCadence')
          }}<input
            v-model.number="interval"
            type="number"
            :min="inHours ? 1 : 1 / HOURS_PER_SIM_YEAR"
            :max="inHours ? 100 * HOURS_PER_SIM_YEAR : 100"
            step="any"
        /></label>
        <button type="button" @click="changeCadenceUnit">
          {{ t(inHours ? 'transitUseYears' : 'transitUseHours') }}
        </button>
        <label
          >{{ t('transitFirstSample')
          }}<input
            v-model.number="firstHours"
            type="number"
            min="1"
            :max="100 * HOURS_PER_SIM_YEAR"
            step="any"
            :placeholder="t('transitFirstDefault')"
        /></label>
        <label>{{ t('swCount') }}<input v-model.number="count" type="number" min="1" max="96" /></label>
      </div>
      <p v-if="data.campaign">
        {{ data.campaign.station }} → {{ data.campaign.target }} · {{ t('swRemaining') }}
        {{ data.campaign.remaining }} · {{ t('swReturnYear') }} {{ format(data.campaign.finishes_year) }}
      </p>
      <button v-if="data.campaign" type="button" :disabled="!writable" @click="send({ type: 'stop_photometry' })">
        {{ t('swStop') }}
      </button>
      <button
        v-else
        type="button"
        :disabled="
          !writable ||
          level < 1 ||
          (band === 'spectrum' && level < 3) ||
          !campaign.success ||
          !data.stations.includes(station) ||
          !currentTargets.some((s) => s.catalog_id === target)
        "
        @click="observe"
      >
        {{ t('swStart') }}
      </button>
      <p v-if="!level">{{ t('swNeedObs') }}</p>
      <fieldset v-if="galacticSurvey" class="gal-survey">
        <legend>{{ t('galSurveyHeading') }}</legend>
        <p class="gal-summary">
          {{ t('galSurveyRadius') }} {{ galacticSurvey.survey_radius_ly.toLocaleString() }} ly ·
          {{ t('galSurveySectors') }} {{ galacticSurvey.sectors_in_range }} ·
          {{ t('galSurveyScreened') }} ~{{ formatScreened(galacticSurvey.screened_stars_est) }} ·
          {{ t('galSurveyNarrowFov') }} {{ formatFov(galacticSurvey.narrow_fov_min_deg2) }} deg²
        </p>
        <p class="gal-caption">
          {{ t('galSurveyCandidates') }}: {{ galacticSurvey.candidates.length }}
        </p>
        <ul class="gal-list">
          <li v-for="c in galacticSurvey.candidates" :key="c.catalog_id" :class="{ 'is-selected': target === c.catalog_id }">
            <div class="gal-item-meta">
              <strong>{{ c.label }}</strong>
              <span>{{ c.distance_ly.toFixed(1) }} ly · {{ c.sector_id }} · {{ t(`galTier_${c.tier}`) }} · {{ t(`galClue_${c.clue}`) }}</span>
            </div>
            <button type="button" @click="target = c.catalog_id">{{ t('galSurveySelect') }}</button>
          </li>
        </ul>
      </fieldset>
      <h3>{{ t('swReadings') }} · {{ station }} → {{ target }}</h3>
      <p v-if="!samples.length">{{ t('swEmpty') }}</p>
      <template v-else>
        <svg viewBox="0 0 300 64" role="img" :aria-label="t('swReadings')">
          <g v-for="(d, i) in dots" :key="i">
            <line :x1="d.x" :x2="d.x" :y1="d.y - d.err" :y2="d.y + d.err" stroke="currentColor" />
            <circle :cx="d.x" :cy="d.y" r="1.6" fill="currentColor" />
          </g>
        </svg>
        <p>{{ t('swPeriod') }} · {{ period ? format(period) + ' ' + t('simulationYears') : t('swUnresolved') }}</p>
        <p v-if="band === 'spectrum' || hasSpectrum">{{ t('transitContrast') }}</p>
        <div class="swarm-log">
          <table>
            <thead>
              <tr>
                <th>{{ t('swSourceYear') }}</th>
                <th>{{ t('swSampleYear') }}</th>
                <th>{{ t('swReturnYear') }}</th>
                <th>{{ t('swOptical') }} ± σ</th>
                <th>{{ t('swInfrared') }} ± σ</th>
                <th v-if="hasSpectrum">0.76 μm · Δ ppm ± σ</th>
                <th v-if="hasSpectrum">1.4 μm · Δ ppm ± σ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(s, i) in samples.slice().reverse()" :key="i">
                <td>{{ s.source_year.toFixed(6) }}</td>
                <td>{{ s.sample_year.toFixed(6) }}</td>
                <td>{{ s.received_year.toFixed(6) }}</td>
                <td>{{ format(s.optical) }} ± {{ format(s.sigma) }}</td>
                <td>
                  {{
                    s.infrared === undefined
                      ? '—'
                      : (s.ir_band === 'mid' ? '12' : '70') +
                        ' μm · ' +
                        format(s.infrared) +
                        ' ± ' +
                        format(s.ir_sigma!)
                  }}
                </td>
                <td v-if="hasSpectrum">
                  {{
                    s.spectrum
                      ? format(s.spectrum.oxygen_ppm) + ' ± ' + format(s.spectrum.sigma_ppm)
                      : s.spectrum === null
                        ? t('transitWeak')
                        : '—'
                  }}
                </td>
                <td v-if="hasSpectrum">
                  {{
                    s.spectrum
                      ? format(s.spectrum.water_ppm) + ' ± ' + format(s.spectrum.sigma_ppm)
                      : s.spectrum === null
                        ? t('transitWeak')
                        : '—'
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped>
.swarm-panel {
  display: grid;
  gap: 0.7rem;
}
.swarm-panel label {
  display: grid;
  gap: 0.25rem;
}
.swarm-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
  gap: 0.55rem;
}
.swarm-panel input,
.swarm-panel select {
  width: 100%;
  min-width: 0;
}
.swarm-panel svg {
  display: block;
  width: 100%;
  height: 5rem;
  color: var(--accent, #56cac3);
  background: #101922;
}
.swarm-panel fieldset {
  min-width: 0;
}
.swarm-log {
  overflow: auto;
  max-height: 15rem;
}
.swarm-log td,
.swarm-log th {
  padding: 0.25rem;
  text-align: left;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.gal-survey {
  display: grid;
  gap: 0.45rem;
}
.gal-summary,
.gal-caption {
  margin: 0;
  font-size: 0.85em;
  opacity: 0.88;
  font-variant-numeric: tabular-nums;
}
.gal-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.35rem;
  max-height: 12rem;
  overflow: auto;
}
.gal-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.35rem 0.45rem;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 4px;
}
.gal-list li.is-selected {
  border-color: var(--accent, #56cac3);
}
.gal-item-meta {
  display: grid;
  gap: 0.15rem;
  font-size: 0.84em;
  min-width: 0;
}
.gal-item-meta span {
  opacity: 0.78;
  font-variant-numeric: tabular-nums;
}
</style>
