<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SIM_SECONDS_PER_YEAR, type PublicCatalog, type RayType, type SeatCommandEnvelope, type SeatViewProjection, type StealthMode } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';

type Action = SeatCommandEnvelope['action'];
const props = withDefaults(defineProps<{
  subTab?: 'stealth' | 'migration' | 'achievements';
  catalog: PublicCatalog;
  view?: SeatViewProjection;
  writable: boolean;
  t: (key: TranslationKey) => string;
  send: (action: Action) => Promise<boolean>;
}>(), {
  subTab: 'stealth',
});

const telemetry = computed(() => props.view?.['self.telemetry']);
const stealth = computed(() => telemetry.value?.stealth);
const ops = computed(() => telemetry.value?.operations);
const sector = computed(() => telemetry.value?.sector);
const levels = computed(() => telemetry.value?.tech_levels_5);
const achievements = computed(() => telemetry.value?.achievements ?? []);
const wavefronts = computed(() => props.view?.['lightcone.wavefronts'] ?? []);

const stealthChoice = ref<StealthMode>('none');
watch(() => stealth.value?.mode, m => { if (m) stealthChoice.value = m; }, { immediate: true });

const stealthModes: readonly StealthMode[] = ['none', 'emcon', 'hemisphere', 'heat_sink', 'vent_sink', 'blackbody_mimic'];
const rayTypes: readonly RayType[] = ['ping', 'laser', 'decoy_probe', 'kinetic_pulse', 'rkv', 'berserker', 'dyson_beam', 'induce_grb'];
const rayChoice = ref<RayType>('ping');
const targetChoice = ref('');
const pingMsg = ref('');
const migrateDest = ref('B');

const candidateTargets = computed(() => {
  const list: Array<{ id: string; label: string; dir: readonly [number, number, number]; ranged: boolean }> = [];
  for (const wf of wavefronts.value) {
    if (wf.kind === 'ranged') list.push({ id: wf.target_node_id, label: `${wf.event_id} (3D)`, dir: wf.local_dir_vec3, ranged: true });
    else if (wf.kind === 'bearing') list.push({ id: wf.event_id, label: `${wf.event_id} (2D)`, dir: wf.local_dir_vec3, ranged: false });
  }
  const coreId = telemetry.value?.core_node_id ?? 'A';
  for (const star of props.catalog) {
    if (star.catalog_id === coreId) continue;
    list.push({ id: star.catalog_id, label: `${star.label} · ${star.spectral_type}`, dir: star.local_pos_vec3, ranged: true });
  }
  return list;
});

watch(candidateTargets, list => {
  if (!targetChoice.value && list.length) targetChoice.value = list[0]!.id;
}, { immediate: true });

const migrationCandidates = computed(() => {
  const coreId = telemetry.value?.core_node_id ?? 'A';
  const dead = new Set((props.view?.['self.network'].nodes ?? [])
    .filter(n => n.last_confirmed_status === 'destroyed' || n.last_confirmed_status === 'seceded')
    .map(n => n.node_id));
  return props.catalog.filter(s => s.catalog_id !== coreId && !dead.has(s.catalog_id));
});
watch(migrationCandidates, list => {
  if (list.length && !list.some(s => s.catalog_id === migrateDest.value)) migrateDest.value = list[0]!.catalog_id;
}, { immediate: true });

function applyStealth() {
  if (!props.writable) return;
  const mode = stealthChoice.value;
  void props.send({
    type: 'set_stealth_mode',
    mode,
    ...(mode === 'hemisphere' ? { axis_vec3: [1, 0, 0] as [number, number, number] } : {}),
  });
}

function fireRay() {
  if (!props.writable) return;
  const chosen = candidateTargets.value.find(c => c.id === targetChoice.value);
  const dir: [number, number, number] = chosen ? [chosen.dir[0], chosen.dir[1], chosen.dir[2]] : [1, 0, 0];
  const isStrike = !['ping', 'laser', 'decoy_probe'].includes(rayChoice.value);
  void props.send({
    type: 'emit_directed_ray',
    ray_type: rayChoice.value,
    local_dir_vec3: dir,
    options: {
      ...(isStrike && chosen ? { target_node_id: chosen.id } : {}),
      ...(rayChoice.value === 'ping' && pingMsg.value.trim() ? { message: pingMsg.value.trim() } : {}),
    },
  });
}

function launchMigration() {
  if (!props.writable || !migrateDest.value) return;
  void props.send({ type: 'migrate_seed', destination_node_id: migrateDest.value });
}
</script>

<template>
  <div v-if="subTab === 'stealth'" class="hud-section">
    <p v-if="!stealth || !ops" class="meta-line">{{ t('constructionOffline') }}</p>
    <template v-else>
      <p v-if="sector" class="eyebrow">
        {{ t('sectorBadge') }} {{ sector.sector_id }} · {{ sector.spectral_type }} ({{ sector.age_gyr.toFixed(2) }} Gyr)
        <template v-if="telemetry?.local_clutter_noise_ratio && telemetry.local_clutter_noise_ratio > 1">
          · {{ t('clutterRatio') }} ×{{ telemetry.local_clutter_noise_ratio.toFixed(2) }}
        </template>
      </p>
      <p v-if="ops.monument_active" class="status-line" role="status"><strong>{{ t('monumentActive') }}</strong></p>

      <form class="subblock stack-form" @submit.prevent="applyStealth">
        <div class="subblock-title">{{ t('stealthMode') }}</div>
        <label class="field-label">
          <select v-model="stealthChoice" :disabled="!writable">
            <option v-for="m in stealthModes" :key="m" :value="m">{{ t(`stealth_${m}`) }}</option>
          </select>
        </label>
        <div class="progress-bar"><span :style="{ width: `${Math.min(100, stealth.heat_sink_pct)}%` }"></span></div>
        <p class="meta-line">
          {{ t('heatSinkLoad') }} {{ stealth.heat_sink_pct.toFixed(1) }}% · EM ×{{ stealth.em_visibility_mult }}
          <template v-if="stealth.heat_vent_rem_real_s > 0"> · {{ t('heatVentEta') }} {{ (stealth.heat_vent_rem_real_s / 60).toFixed(1) }} {{ t('realMinutes') }}</template>
          <template v-if="stealth.suppressed_rem_sim_s > 0"> · {{ t('stealthSuppressed') }} {{ (stealth.suppressed_rem_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simulationYears') }}</template>
        </p>
        <button type="submit" :disabled="!writable">{{ t('applyStealth') }}</button>
      </form>

      <form class="subblock stack-form" @submit.prevent="fireRay">
        <div class="subblock-title">{{ t('rayHeading') }}<template v-if="ops.m_recoil_active"> · {{ t('recoilActive') }}</template></div>
        <p class="meta-line">
          {{ t('beaconCooldown') }} {{ ops.beacon_cd_rem_real_s.toFixed(0) }}s ·
          {{ t('strikeCooldown') }} {{ ops.strike_cd_rem_real_s.toFixed(0) }}s ·
          {{ t('activeDecoys') }} {{ ops.decoy_active_count }} / 2
        </p>
        <label class="field-label">
          <span>{{ t('rayType') }}</span>
          <select v-model="rayChoice" :disabled="!writable">
            <option v-for="rt in rayTypes" :key="rt" :value="rt">{{ t(`ray_${rt}`) }}</option>
          </select>
        </label>
        <label v-if="candidateTargets.length" class="field-label">
          <span>{{ t('rayTarget') }}</span>
          <select v-model="targetChoice" :disabled="!writable">
            <option v-for="cand in candidateTargets" :key="cand.id" :value="cand.id">{{ cand.label }}</option>
          </select>
        </label>
        <input v-if="rayChoice === 'ping'" v-model="pingMsg" maxlength="120" :disabled="!writable" placeholder="PING" />
        <button type="submit" class="primary" :disabled="!writable">{{ t('fireRay') }}</button>
      </form>
    </template>
  </div>

  <div v-else-if="subTab === 'migration' && ((levels?.persist ?? 0) >= 4 || telemetry?.migration)" class="subblock stack-form">
    <div class="subblock-title">{{ t('migrateHeading') }}</div>
    <p v-if="telemetry?.migration" class="status-line">
      {{ t('migrateInFlight') }} {{ telemetry.migration.destination_node_id }} · ETA {{ (telemetry.migration.eta_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simulationYears') }}
    </p>
    <form v-else class="stack-form" @submit.prevent="launchMigration">
      <label class="field-label">
        <span>{{ t('migrateTarget') }}</span>
        <select v-model="migrateDest" :disabled="!writable">
          <option v-for="s in migrationCandidates" :key="s.catalog_id" :value="s.catalog_id">{{ s.label }} · {{ s.spectral_type }}</option>
        </select>
      </label>
      <p v-if="(telemetry?.migrate_cd_rem_real_s ?? 0) > 0" class="meta-line">{{ t('migrateCooldown') }} {{ ((telemetry?.migrate_cd_rem_real_s ?? 0) / 60).toFixed(1) }} {{ t('realMinutes') }}</p>
      <button type="submit" class="primary" :disabled="!writable || (telemetry?.migrate_cd_rem_real_s ?? 0) > 0">{{ t('migrateLaunch') }}</button>
    </form>
  </div>

  <div v-else-if="subTab === 'achievements' && achievements.length" class="subblock">
    <div class="subblock-title">{{ t('achievementsHeading') }}</div>
    <ul class="compact-list">
      <li v-for="ach in achievements" :key="ach.id"><span>★ {{ t(`ach_${ach.id}`) }}</span></li>
    </ul>
  </div>
</template>
