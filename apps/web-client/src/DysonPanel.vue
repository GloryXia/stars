<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  SIM_SECONDS_PER_YEAR,
  anglesFromDirection,
  directionFromAngles,
  dysonPlanSchema,
  foldExposuresByPeriod,
  HOURS_PER_SIM_YEAR,
  campaignPlanSchema,
  kardashevFromWatts,
  measuredPeriod,
  orbitalPeriod,
  orbitalSwarmLedger,
  orbitalThermalBounds,
  radiatorAreaRatio,
  swarmOutput,
  swarmThermalExposure,
  directionalSignature,
  type PhotometryClassificationKind,
  type PublicCatalog,
  type DysonPlan,
  type DysonBatch,
  type SeatCommandEnvelope,
  type SeatViewProjection,
} from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import { UiField, UiSelect, type UiSelectOption } from './ui/index.js';

const props = withDefaults(
  defineProps<{
    mode: 'build' | 'observe';
    locale?: Locale;
    catalog: PublicCatalog;
    view: SeatViewProjection;
    writable: boolean;
    send: (action: SeatCommandEnvelope['action']) => Promise<boolean>;
    t: (key: TranslationKey) => string;
  }>(),
  { locale: 'zh-CN' },
);

const formatWatts = (w: number) => (w <= 0 ? '0 W' : `${w.toExponential(2)} W`);
const formatSci = (v: number) => (v <= 0 ? '0' : v < 10_000 ? v.toLocaleString(undefined, { maximumFractionDigits: 1 }) : v.toExponential(2));
const interceptedK = computed(() => {
  const w = data.value?.intercepted_w ?? 0;
  return w > 0 ? kardashevFromWatts(w) : null;
});
const activeLedger = computed(() => orbitalSwarmLedger(batches.value.map((b) => b.batch)));
const activeThermalExposure = computed(() => swarmThermalExposure(batches.value.map((b) => b.batch)));

const data = computed(() => props.view['self.dyson']);
const telemetry = computed(() => props.view['self.telemetry']);
const core = computed(() => telemetry.value.core_node_id ?? 'A');
const home = computed(() => props.catalog.find((s) => s.catalog_id === core.value));
const year = computed(() => props.view.t_sim_s / SIM_SECONDS_PER_YEAR);

// --- Dyson Swarm Build Mode ---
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
  (data.value?.batches ?? [])
    .map((batch, index) => ({ batch, index }))
    .filter((b) => b.batch.host === core.value && b.batch.end_year === undefined),
);
function loadBatch() {
  const old = data.value?.batches[refit.value];
  if (old) Object.assign(plan, old.plan);
}
const inputs = [
  ['mass_t', 'swMass', 5, 1000],
  ['radius_au', 'swRadius', 0.25, 8],
  ['pole_lon', 'swPoleLon', 0, 360],
  ['pole_lat', 'swPoleLat', -90, 90],
  ['phase_deg', 'swPhase', 0, 360],
  ['radiator_share', 'swShare', 0.01, 0.99],
  ['temperature_k', 'swTemp', 40, 600],
  ['vent_lon', 'swVentLon', 0, 360],
  ['vent_lat', 'swVentLat', -90, 90],
] as const;
const longitude = ref(0);
const latitude = ref(0);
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
  ) {
    return;
  }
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
    ledger: orbitalSwarmLedger(forecast),
    thermalExposure: swarmThermalExposure(forecast),
    wienPeakUm: Number((2898 / config.data.temperature_k).toFixed(2)),
    period,
    minimum,
    mid: curve[0]!.mid,
    far: curve[0]!.far,
    path: curve.map((s, i) => `${(i * 300) / 144},${4 + ((1 - s.optical) / (1 - floor)) * 56}`).join(' '),
  };
});
const hasOrbitalIndustry = computed(() => (telemetry.value.n_worlds ?? 1) >= 2);
const thermal = computed(() =>
  home.value && Number.isFinite(plan.radius_au) && plan.radius_au > 0
    ? orbitalThermalBounds(plan.radius_au, home.value.spectral_type)
    : undefined,
);
const batchTooSmall = computed(() => !Number.isFinite(plan.mass_t) || plan.mass_t < 5);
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
    !batchTooSmall.value &&
    !orbitTooHot.value &&
    !radiatorTooCold.value &&
    (await props.send({
      type: 'build_dyson_batch',
      plan: { ...plan },
      ...(refit.value >= 0 && { replace_index: refit.value }),
    }))
  ) {
    refit.value = -1;
  }
}

// --- Unified Sky Observation, Peaceful Beacon & Stellar Photometry ---
const level = computed(() => telemetry.value.observatory_tier);
const wavefronts = computed(() => props.view['lightcone.wavefronts']);
const beacon = computed(() => telemetry.value.beacon);

interface PingOption {
  id: string;
  label: string;
  meta?: string;
  dir: [number, number, number];
}

const pingTargets = computed<PingOption[]>(() => {
  const out: PingOption[] = [];
  const coreStar = home.value ?? props.catalog[0];
  for (const wf of wavefronts.value) {
    const dir = wf.kind === 'weak' ? wf.coarse_dir_vec3 : wf.local_dir_vec3;
    const angles = anglesFromDirection(dir);
    const kindLabel = wf.kind === 'ranged' ? props.t('obsRanged') : wf.kind === 'bearing' ? props.t('obsBearing') : props.t('obsWeak');
    out.push({
      id: `wf:${wf.event_id}`,
      label: wf.peer_signal
        ? `${wf.peer_signal.kind === 'ping' ? props.t('peerPingBadge') : props.t('peerEpitaphBadge')} · ${wf.peer_signal.sender_tag}`
        : wf.phenomenon_edition
          ? `${wf.phenomenon_edition.name[props.locale]} · ${wf.band.toUpperCase()}`
          : `${kindLabel} · ${wf.band.toUpperCase()} (${angles.theta_deg.toFixed(1)}°, ${angles.phi_deg.toFixed(1)}°)`,
      meta: `SNR ${wf.snr_current.toFixed(1)}`,
      dir: [dir[0], dir[1], dir[2]],
    });
  }
  if (coreStar) {
    for (const star of data.value?.fields ?? []) {
      if (!star.local_pos_vec3) continue;
      const dx = star.local_pos_vec3[0] - coreStar.local_pos_vec3[0];
      const dy = star.local_pos_vec3[1] - coreStar.local_pos_vec3[1];
      const dz = star.local_pos_vec3[2] - coreStar.local_pos_vec3[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 0) continue;
      out.push({
        id: `peer-star:${star.catalog_id}`,
        label: `${props.t('peerStarPrefix')} · ${star.label}`,
        meta: `${dist.toFixed(1)} LY`,
        dir: [dx / dist, dy / dist, dz / dist],
      });
    }
    for (const star of props.catalog) {
      if (star.catalog_id === coreStar.catalog_id) continue;
      const dx = star.local_pos_vec3[0] - coreStar.local_pos_vec3[0];
      const dy = star.local_pos_vec3[1] - coreStar.local_pos_vec3[1];
      const dz = star.local_pos_vec3[2] - coreStar.local_pos_vec3[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist <= 0) continue;
      out.push({
        id: `star:${star.catalog_id}`,
        label: `${star.label} (${star.catalog_id})`,
        meta: `${dist.toFixed(2)} LY`,
        dir: [dx / dist, dy / dist, dz / dist],
      });
    }
  }
  return out;
});

const selectedPingId = ref('');
const pingMessage = ref('');
const pingInputEl = ref<HTMLInputElement | null>(null);
function replyToWavefront(eventId: string) {
  selectedPingId.value = `wf:${eventId}`;
  pingInputEl.value?.focus();
}
watch(
  pingTargets,
  (list) => {
    if (!list.some((item) => item.id === selectedPingId.value)) {
      selectedPingId.value = list[0]?.id ?? '';
    }
  },
  { immediate: true },
);
const pingSelectOptions = computed<UiSelectOption<string>[]>(() =>
  pingTargets.value.map((item) => ({ value: item.id, label: item.label, meta: item.meta })),
);
const canSendPing = computed(
  () => props.writable && beacon.value.can_ping && beacon.value.ping_cd_rem_real_s <= 0 && pingTargets.value.some((p) => p.id === selectedPingId.value),
);
async function transmitPing() {
  const chosen = pingTargets.value.find((p) => p.id === selectedPingId.value);
  if (!chosen || !canSendPing.value) return;
  const trimmed = pingMessage.value.trim();
  const ok = await props.send({
    type: 'send_beacon_ping',
    local_dir_vec3: chosen.dir,
    ...(trimmed && { message: trimmed }),
  });
  if (ok) pingMessage.value = '';
}

function wavefrontDistLy(wf: SeatViewProjection['lightcone.wavefronts'][number]): string | null {
  if (wf.kind !== 'ranged') return null;
  const origin = home.value?.local_pos_vec3 ?? [0, 0, 0];
  const d = Math.hypot(
    wf.local_pos_vec3[0] - origin[0],
    wf.local_pos_vec3[1] - origin[1],
    wf.local_pos_vec3[2] - origin[2],
  );
  return `${d.toFixed(2)} LY`;
}

// --- Stellar Photometry ---
const station = ref(core.value);
const target = ref('');
const interval = ref(0.05);
const count = ref(48);
const band = ref<'optical' | 'mid' | 'far' | 'spectrum'>('optical');
const inHours = ref(false);
const firstHours = ref<number | ''>('');
function changeCadenceUnit() {
  interval.value = inHours.value ? interval.value / HOURS_PER_SIM_YEAR : interval.value * HOURS_PER_SIM_YEAR;
  inHours.value = !inHours.value;
}
const journalStations = computed(() => [
  ...new Set([...(data.value?.stations ?? [core.value]), ...(data.value?.samples ?? []).map((s) => s.station)]),
]);
const galacticSurvey = computed(() => data.value?.galactic_survey);
const currentTargets = computed(() =>
  [
    ...props.catalog,
    ...(data.value?.fields ?? []),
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
  for (const s of data.value?.samples ?? []) {
    if (s.station === station.value && !entries.has(s.target)) entries.set(s.target, s.target);
  }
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
  (data.value?.samples ?? []).filter((p) => p.station === station.value && p.target === target.value),
);
const allTargetSamples = computed(() =>
  (data.value?.samples ?? []).filter((p) => p.target === target.value),
);
const hasSpectrum = computed(() => samples.value.some((s) => s.spectrum !== undefined));
const period = computed(() => measuredPeriod(samples.value));
const plotMode = ref<'time' | 'phase'>('time');
const foldPeriod = ref(1.0);
const selectedClassification = ref<PhotometryClassificationKind>('exoplanet_biosphere');

watch(
  [target, period],
  ([, detected], [prevTarget]) => {
    if (target.value !== prevTarget && detected) {
      foldPeriod.value = Number(Math.max(0.05, Math.min(8, detected)).toFixed(3));
    }
  },
);

function applyAutoPeriod() {
  if (period.value) {
    foldPeriod.value = Number(Math.max(0.05, Math.min(8, period.value)).toFixed(4));
    plotMode.value = 'phase';
  }
}

function scaleFoldPeriod(mult: number) {
  foldPeriod.value = Number(Math.max(0.02, Math.min(12, foldPeriod.value * mult)).toFixed(4));
  plotMode.value = 'phase';
}

const foldedData = computed(() => foldExposuresByPeriod(samples.value, foldPeriod.value));

const dots = computed(() => {
  const s = samples.value;
  if (!s.length) return [];
  const lo = Math.min(...s.map((v) => v.optical - v.sigma));
  const hi = Math.max(...s.map((v) => v.optical + v.sigma));
  if (plotMode.value === 'phase') {
    return foldedData.value.points.map((pt) => ({
      x: 5 + 290 * pt.phase,
      y: 4 + (52 * (hi - pt.sample.optical)) / (hi - lo || 1),
      err: (52 * pt.sample.sigma) / (hi - lo || 1),
      hasIr: pt.sample.infrared !== undefined && pt.sample.ir_sigma !== undefined && pt.sample.infrared > 3 * pt.sample.ir_sigma,
      hasSpec: pt.sample.spectrum != null && (pt.sample.spectrum.oxygen_ppm > 3 * pt.sample.spectrum.sigma_ppm || pt.sample.spectrum.water_ppm > 3 * pt.sample.spectrum.sigma_ppm),
    }));
  }
  const first = s[0]!.source_year;
  const last = s[s.length - 1]!.source_year;
  return s.map((v) => ({
    x: 5 + (290 * (v.source_year - first)) / (last - first || 1),
    y: 4 + (52 * (hi - v.optical)) / (hi - lo || 1),
    err: (52 * v.sigma) / (hi - lo || 1),
    hasIr: v.infrared !== undefined && v.ir_sigma !== undefined && v.infrared > 3 * v.ir_sigma,
    hasSpec: v.spectrum != null && (v.spectrum.oxygen_ppm > 3 * v.spectrum.sigma_ppm || v.spectrum.water_ppm > 3 * v.spectrum.sigma_ppm),
  }));
});

const multiBandDiagnostics = computed(() => {
  const s = allTargetSamples.value;
  if (!s.length) return null;
  const sortedOpt = s.map((v) => v.optical).sort((a, b) => a - b);
  const baseOpt = sortedOpt[Math.floor(sortedOpt.length * 0.75)] ?? 0;
  let maxDipSigma = 0;
  let maxIrSigma = 0;
  let peakIrLabel = '—';
  let maxSpecSigma = 0;
  for (const item of s) {
    if (item.sigma > 0) {
      maxDipSigma = Math.max(maxDipSigma, (baseOpt - item.optical) / item.sigma);
    }
    if (item.infrared !== undefined && item.ir_sigma && item.ir_sigma > 0) {
      const irSnr = item.infrared / item.ir_sigma;
      if (irSnr > maxIrSigma) {
        maxIrSigma = irSnr;
        peakIrLabel = `${item.ir_band === 'mid' ? '12' : '70'} μm · ${irSnr.toFixed(1)}σ`;
      }
    }
    if (item.spectrum && item.spectrum.sigma_ppm > 0) {
      const spSnr = Math.max(item.spectrum.oxygen_ppm, item.spectrum.water_ppm) / item.spectrum.sigma_ppm;
      maxSpecSigma = Math.max(maxSpecSigma, spSnr);
    }
  }
  return {
    maxDipSigma,
    peakIrLabel,
    maxSpecSigma,
  };
});

const tentativeStatus = computed(() => (target.value ? data.value?.tentative_targets?.[target.value] : undefined));
const targetVerdict = computed(() => (target.value ? data.value?.classifications?.[target.value] : undefined));
const classificationOptions = computed<UiSelectOption<PhotometryClassificationKind>[]>(() =>
  (['exoplanet_biosphere', 'circumstellar_dust', 'stellar_variable', 'artificial_swarm'] as const).map((k) => ({
    value: k,
    label: props.t(`swClass_${k}`),
  })),
);
const canSubmitClassification = computed(() => {
  if (!props.writable || !target.value || allTargetSamples.value.length < 3) return false;
  const v = targetVerdict.value;
  if (!v) return true;
  if (v.accurate) return false;
  return allTargetSamples.value.length >= v.sample_count_at_submit + 4;
});
async function submitClassification() {
  if (!canSubmitClassification.value || !target.value) return;
  await props.send({
    type: 'classify_photometry_target',
    target: target.value,
    classification: selectedClassification.value,
  });
}
const format = (n: number) => n.toPrecision(4);

const refitOptions = computed<UiSelectOption<number>[]>(() => [
  { value: -1, label: props.t('swNew') },
  ...batches.value.map((entry) => ({
    value: entry.index,
    label: `${props.t('swRefit')} #${entry.index + 1}`,
    meta: `${entry.batch.plan.mass_t} t`,
  })),
]);
const layoutOptions = computed<UiSelectOption<DysonPlan['layout']>[]>(() =>
  (['ring', 'clump', 'pair'] as const).map((k) => ({ value: k, label: props.t(k) })),
);
const stationOptions = computed<UiSelectOption<string>[]>(() =>
  journalStations.value.map((id) => ({ value: id, label: id })),
);
const targetOptions = computed<UiSelectOption<string>[]>(() =>
  targets.value.map((s) => ({ value: s.catalog_id, label: s.label })),
);
const bandOptions = computed<UiSelectOption<'optical' | 'mid' | 'far' | 'spectrum'>[]>(() => [
  { value: 'optical', label: props.t('swOptical'), meta: '≥15 t' },
  { value: 'mid', label: '+ 12 μm', meta: '≥30 t', disabled: level.value < 2 },
  { value: 'spectrum', label: props.t('transmissionSpectrum'), meta: '≥60 t', disabled: level.value < 3 },
  { value: 'far', label: '+ 70 μm', meta: '≥60 t', disabled: level.value < 3 },
]);
</script>

<template>
  <section class="survey swarm-panel">
    <template v-if="mode === 'build' && data">
      <h2>{{ t('swBuild') }} · {{ core }}</h2>
      <p>
        {{ t('swInstalled') }} {{ batches.length }} · {{ t('swPower') }} {{ format(data.power) }}
        <template v-if="data.intercepted_w && data.intercepted_w > 0">
          · {{ t('swOrbitalPower') }} {{ formatWatts(data.intercepted_w) }}
          <template v-if="interceptedK !== null"> (K_orbital {{ interceptedK.toFixed(2) }})</template>
        </template>
      </p>
      <p v-if="batches.length && activeLedger.collector_area_km2 > 0" class="gal-summary">
        {{ t('swSeedLedger') }}: {{ activeLedger.seed_kits_t.toFixed(1) }} t →
        {{ formatSci(activeLedger.insitu_mass_mt) }} {{ t('swInsituUnit') }} →
        {{ formatSci(activeLedger.collector_area_km2) }} {{ t('swAreaUnit') }}
      </p>
      <p v-if="batches.length && activeThermalExposure.dominant_peak_um !== null" class="gal-summary">
        {{ t('swWienPeak') }} {{ activeThermalExposure.dominant_peak_um.toFixed(1) }} μm ·
        {{ t('swEclipticExposure') }} {{ (activeThermalExposure.exposure_index * 100).toFixed(1) }}% ·
        {{ t('swPerturbRate') }} ×{{ activeThermalExposure.impact_perturbation_mult.toFixed(2) }}
      </p>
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
            {{ format(preview.power) }} · {{ t('swOrbitalPower') }} {{ formatWatts(preview.power_w) }}
            <template v-if="preview.ledger.orbital_k !== null"> (K_orbital {{ preview.ledger.orbital_k.toFixed(2) }})</template>
          </p>
          <p class="gal-summary">
            {{ t('swSeedLedger') }}: {{ preview.ledger.seed_kits_t.toFixed(1) }} t →
            {{ formatSci(preview.ledger.insitu_mass_mt) }} {{ t('swInsituUnit') }} →
            {{ formatSci(preview.ledger.collector_area_km2) }} {{ t('swAreaUnit') }}
          </p>
          <svg viewBox="0 0 300 64" role="img" :aria-label="t('swCurve')">
            <polyline :points="preview.path" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
          <p>
            {{ t('swCurve') }} · 0–{{ format(preview.period) }} {{ t('simulationYears') }} · {{ t('swMinimum') }}
            {{ (100 * preview.minimum).toFixed(2) }}%
          </p>
          <p>{{ t('swHeat') }} · 12 μm {{ format(preview.mid) }} · 70 μm {{ format(preview.far) }}</p>
          <p class="gal-summary">
            {{ t('swWienPeak') }} {{ preview.wienPeakUm.toFixed(1) }} μm ·
            {{ t('swEclipticExposure') }} {{ (preview.thermalExposure.exposure_index * 100).toFixed(1) }}% ·
            {{ t('swPerturbRate') }} ×{{ preview.thermalExposure.impact_perturbation_mult.toFixed(2) }}
          </p>
          <p class="gal-summary">{{ t('swPolarStealthTip') }}</p>
          <p v-if="thermal" class="gal-summary">
            {{ t('swThermalBounds') }} {{ thermal.t_bb_k.toFixed(1) }} K ·
            {{ t('swMinRadiator') }} {{ thermal.min_radiator_k }} K ·
            {{ t('swMinOrbit') }} {{ thermal.min_orbit_au }} AU
            <template v-if="areaRatio !== undefined"> · A_rad/A_col {{ areaRatio < 1000 ? areaRatio.toFixed(2) : areaRatio.toExponential(2) }}</template>
          </p>
        </template>
      </fieldset>
      <p v-if="!hasOrbitalIndustry" class="warn-line">{{ t('swNeedOrbitalIndustry') }}</p>
      <p v-else-if="batchTooSmall" class="warn-line">{{ t('swBatchTooSmall') }}</p>
      <p v-else-if="orbitTooHot" class="warn-line">{{ t('swOrbitTooHot') }}</p>
      <p v-else-if="radiatorTooCold" class="warn-line">{{ t('swRadiatorTooCold') }}</p>
      <button
        type="button"
        :disabled="!writable || !preview || !hasOrbitalIndustry || batchTooSmall || orbitTooHot || radiatorTooCold || telemetry.build_queue.length >= 5"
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

    <template v-else-if="mode === 'observe'">
      <!-- 1. Arrived Light-Cone Wavefronts -->
      <fieldset class="gal-survey">
        <legend>{{ t('wavefrontHeading') }}</legend>
        <p v-if="level < 1" class="gal-summary">{{ t('wavefrontNone') }}</p>
        <p v-else-if="!wavefronts.length" class="gal-summary">{{ t('wavefrontListening') }}</p>
        <ul v-else class="gal-list">
          <li v-for="wf in wavefronts" :key="wf.event_id" :class="{ 'is-peer': !!wf.peer_signal }">
            <div class="gal-item-meta">
              <strong>
                <template v-if="wf.peer_signal">
                  {{ wf.peer_signal.kind === 'ping' ? t('peerPingBadge') : t('peerEpitaphBadge') }}
                  <template v-if="wf.kind !== 'weak'"> · {{ wf.peer_signal.sender_tag }}</template>
                  ·
                </template>
                <template v-else-if="wf.phenomenon_edition">{{ wf.phenomenon_edition.name[locale] }} · </template>
                {{ t(wf.kind === 'ranged' ? 'obsRanged' : wf.kind === 'bearing' ? 'obsBearing' : 'obsWeak') }}
                · {{ wf.band.toUpperCase() }}
              </strong>
              <span>
                SNR {{ wf.snr_current.toFixed(1) }} · ±{{ ((wf.dir_sigma_rad * 180) / Math.PI).toFixed(2) }}°
                <template v-if="wf.kind === 'ranged'">
                  · {{ t(`evidence_${wf.ranging_evidence}`) }} · {{ wavefrontDistLy(wf) }}
                </template>
              </span>
              <span v-if="wf.peer_signal && wf.kind === 'weak'">{{ t('peerSignalWeakHint') }}</span>
              <span v-else-if="wf.peer_signal?.kind === 'epitaph'">
                {{ wf.peer_signal.extinction_cause ?? '' }}
                <template v-if="wf.peer_signal.lifespan_sim_yr !== undefined">
                  · {{ t('peerEpitaphMeta') }} {{ wf.peer_signal.lifespan_sim_yr.toFixed(1) }} yr
                </template>
              </span>
              <span v-else-if="wf.phenomenon_edition">{{ wf.phenomenon_edition.description[locale] }}</span>
              <span v-if="wf.kind !== 'weak' && (wf.peer_signal?.message || wf.ping_payload)">
                “{{ wf.peer_signal?.message || wf.ping_payload }}”
              </span>
              <button
                v-if="wf.peer_signal && canSendPing"
                type="button"
                class="ghost-btn"
                @click="replyToWavefront(wf.event_id)"
              >
                {{ t('peerReplyBtn') }}
              </button>
            </div>
          </li>
        </ul>
      </fieldset>

      <!-- 2. Peaceful 1.00c Radio Beacon -->
      <fieldset class="gal-survey">
        <legend>{{ t('beaconHeading') }}</legend>
        <p class="gal-summary">{{ t('beaconDesc') }}</p>
        <div v-if="pingSelectOptions.length" class="swarm-fields">
          <UiField :label="t('beaconTarget')">
            <UiSelect v-model="selectedPingId" :label="t('beaconTarget')" :options="pingSelectOptions" size="sm" />
          </UiField>
          <label>
            {{ t('beaconMessagePh') }}
            <input ref="pingInputEl" v-model="pingMessage" type="text" maxlength="280" :placeholder="t('beaconMessagePh')" />
          </label>
        </div>
        <p class="gal-summary">
          {{ t('beaconCooldown') }}:
          <strong>
            {{ beacon.ping_cd_rem_real_s > 0 ? `${Math.ceil(beacon.ping_cd_rem_real_s)}s` : t('beaconReady') }}
          </strong>
          · {{ t('beaconEchoCount') }}: <strong>{{ beacon.echoes_received }}</strong>
          <template v-if="beacon.silences_observed">
            · {{ t('beaconSilenceCount') }}: <strong>{{ beacon.silences_observed }}</strong>
          </template>
        </p>
        <ul v-if="beacon.outbound_pings?.length" class="gal-list">
          <li v-for="log in beacon.outbound_pings" :key="`${log.target_id}:${log.sent_sim_s}`">
            <div class="gal-item-meta">
              <strong>{{ log.target_id }}</strong>
              <span>
                <template v-if="log.status === 'in_flight'">
                  {{ t('beaconStatus_in_flight') }} {{ (log.expected_return_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simYearUnit') }}
                </template>
                <template v-else>
                  {{ t(`beaconStatus_${log.status}`) }} (T+ {{ (log.expected_return_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simYearUnit') }})
                </template>
              </span>
            </div>
          </li>
        </ul>
        <button id="send-beacon-ping" type="button" :disabled="!canSendPing" @click="transmitPing">
          {{ t('sendPing') }}
        </button>
      </fieldset>

      <!-- 3. Stellar Photometry & Spectroscopy -->
      <template v-if="data">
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
            (band === 'mid' && level < 2) ||
            ((band === 'spectrum' || band === 'far') && level < 3) ||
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
                <strong>{{ c.label }} {{ data.classifications?.[c.catalog_id]?.accurate ? '✓' : data.tentative_targets?.[c.catalog_id] ? '◈' : '' }}</strong>
                <span>{{ c.distance_ly.toFixed(1) }} ly · {{ c.sector_id }} · {{ t(`galTier_${c.tier}`) }} · {{ t(`galClue_${c.clue}`) }}</span>
              </div>
              <button type="button" @click="target = c.catalog_id">{{ t('galSurveySelect') }}</button>
            </li>
          </ul>
        </fieldset>
        <h3>{{ t('swReadings') }} · {{ station }} → {{ target }}</h3>
        <p v-if="tentativeStatus" class="tentative-banner" role="status">
          ◈ {{ t(`swTentative_${tentativeStatus}`) }}
        </p>
        <p v-if="!samples.length">{{ t('swEmpty') }}</p>
        <template v-else>
          <div class="fold-toolbar">
            <div class="fold-mode-btns">
              <button type="button" :aria-pressed="plotMode === 'time'" @click="plotMode = 'time'">
                {{ t('swViewTimeSeries') }}
              </button>
              <button type="button" :aria-pressed="plotMode === 'phase'" @click="plotMode = 'phase'">
                {{ t('swViewPhaseFold') }}
              </button>
              <button v-if="period" type="button" @click="applyAutoPeriod">
                {{ t('swFoldUseAuto') }} ({{ format(period) }})
              </button>
            </div>
            <div v-if="plotMode === 'phase'" class="fold-slider-row">
              <label class="fold-slider-label">
                <span>{{ t('swFoldPeriod') }}</span>
                <input v-model.number="foldPeriod" type="range" min="0.05" max="6" step="0.005" />
              </label>
              <input v-model.number="foldPeriod" class="fold-num" type="number" min="0.02" max="12" step="0.005" />
              <button type="button" @click="scaleFoldPeriod(0.5)">×0.5</button>
              <button type="button" @click="scaleFoldPeriod(2)">×2</button>
            </div>
          </div>

          <svg viewBox="0 0 300 64" role="img" :aria-label="t('swReadings')">
            <line
              v-if="plotMode === 'phase'"
              x1="150"
              x2="150"
              y1="2"
              y2="62"
              stroke="rgba(229, 184, 105, 0.38)"
              stroke-dasharray="2 3"
            />
            <g v-for="(d, i) in dots" :key="i">
              <line :x1="d.x" :x2="d.x" :y1="d.y - d.err" :y2="d.y + d.err" stroke="currentColor" opacity="0.65" />
              <circle
                :cx="d.x"
                :cy="d.y"
                :r="d.hasSpec || d.hasIr ? 2.1 : 1.6"
                :fill="d.hasSpec ? '#7be0b8' : d.hasIr ? '#e5b869' : 'currentColor'"
              />
            </g>
          </svg>
          <p class="gal-summary">
            {{ t('swPeriod') }} · {{ period ? format(period) + ' ' + t('simulationYears') : t('swUnresolved') }}
            <template v-if="plotMode === 'phase'">
              · {{ t('swFoldSnr') }} <strong>{{ foldedData.trough_snr.toFixed(2) }}σ</strong>
            </template>
          </p>
          <p v-if="multiBandDiagnostics" class="gal-summary">
            {{ t('swDiagOptical') }}: <strong>{{ multiBandDiagnostics.maxDipSigma.toFixed(1) }}σ</strong>
            · {{ t('swDiagIr') }}: <strong>{{ multiBandDiagnostics.peakIrLabel }}</strong>
            <template v-if="multiBandDiagnostics.maxSpecSigma > 0">
              · {{ t('swDiagSpec') }}: <strong>{{ multiBandDiagnostics.maxSpecSigma.toFixed(1) }}σ</strong>
            </template>
          </p>
          <p v-if="band === 'spectrum' || hasSpectrum">{{ t('transitContrast') }}</p>

          <fieldset class="gal-survey classify-box">
            <legend>{{ t('swClassifyHeading') }}</legend>
            <p v-if="targetVerdict" class="verdict-line" :class="targetVerdict.accurate ? 'is-hit' : 'is-miss'" role="status">
              <template v-if="targetVerdict.accurate">
                ✓ {{ t(`swClass_${targetVerdict.classification}`) }} · {{ t('swVerdictHit') }} +{{ targetVerdict.reward_points.toFixed(1) }}
              </template>
              <template v-else>
                ✗ {{ t(`swClass_${targetVerdict.classification}`) }} · {{ t('swVerdictMiss') }}
              </template>
            </p>
            <template v-if="!targetVerdict?.accurate">
              <div class="classify-controls">
                <UiSelect
                  v-model="selectedClassification"
                  :label="t('swClassifyHeading')"
                  :options="classificationOptions"
                  size="sm"
                />
                <button type="button" :disabled="!canSubmitClassification" @click="submitClassification">
                  {{ t('swClassifySubmit') }}
                </button>
              </div>
              <p v-if="allTargetSamples.length < 3" class="gal-caption">{{ t('swClassifyNeedSamples') }}</p>
            </template>
          </fieldset>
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
.fold-toolbar {
  display: grid;
  gap: 0.4rem;
}
.fold-mode-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.fold-mode-btns button[aria-pressed='true'] {
  border-color: var(--accent, #56cac3);
  color: var(--accent, #56cac3);
}
.fold-slider-row {
  display: grid;
  grid-template-columns: 1fr 4.8rem auto auto;
  align-items: end;
  gap: 0.35rem;
}
.fold-slider-label {
  font-size: 0.82em;
}
.fold-num {
  font-variant-numeric: tabular-nums;
}
.tentative-banner {
  margin: 0;
  padding: 0.38rem 0.5rem;
  font-size: 0.84em;
  border-left: 2px solid #e5b869;
  background: rgba(229, 184, 105, 0.09);
}
.classify-box {
  margin-top: 0.25rem;
}
.classify-controls {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.45rem;
  align-items: center;
}
.verdict-line {
  margin: 0;
  font-size: 0.85em;
}
.verdict-line.is-hit {
  color: #7be0b8;
}
.verdict-line.is-miss {
  color: #e5b869;
}
</style>
