<script setup lang="ts">
import { computed } from 'vue';
import { FULL_SKY_DEG2, MIN_TELESCOPE_OMEGA_DEG2, anglesFromDirection, type SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';

const props = defineProps<{
  view?: SeatViewProjection;
  writable: boolean;
  t: (key: TranslationKey) => string;
}>();
const emit = defineEmits<{ orient: [thetaDeg: number, phiDeg: number, omegaDeg2: number] }>();

const telemetry = computed(() => props.view?.['self.telemetry']);
const telescope = computed(() => telemetry.value?.telescope);
const obsLevel = computed(() => telemetry.value?.tech_levels_5.obs ?? 0);
const wavefronts = computed(() => props.view?.['lightcone.wavefronts'] ?? []);
const minOmega = computed(() => MIN_TELESCOPE_OMEGA_DEG2[obsLevel.value] ?? FULL_SKY_DEG2);

function focusOn(vec: readonly [number, number, number], sigmaRad: number) {
  if (!props.writable || obsLevel.value < 1) return;
  const { theta_deg, phi_deg } = anglesFromDirection(vec);
  const searchOmega = FULL_SKY_DEG2 * (1 - Math.cos(Math.min(Math.PI / 2, sigmaRad * 2.5))) / 2;
  const omega = Math.min(FULL_SKY_DEG2 * 0.25, Math.max(minOmega.value, Number(searchOmega.toPrecision(4))));
  emit('orient', theta_deg, phi_deg, omega);
}
function resetAllSky() {
  if (!props.writable || obsLevel.value < 1) return;
  emit('orient', 0, 0, FULL_SKY_DEG2);
}
const deg = (rad: number) => `${(rad * 180 / Math.PI).toFixed(2)}°`;
const dist = (pos: readonly [number, number, number]) => Math.hypot(pos[0], pos[1], pos[2]).toFixed(1);
const kindKey = { weak: 'obsWeak', bearing: 'obsBearing', ranged: 'obsRanged' } as const;
</script>

<template>
  <section v-if="telescope" class="survey wavefronts" aria-labelledby="wavefront-heading">
    <h2 id="wavefront-heading">{{ t('wavefrontHeading') }}</h2>
    <p v-if="obsLevel >= 1" class="telescope-bar">
      <span>{{ t('telescopeState') }}:
        <template v-if="telescope.omega_deg2 >= FULL_SKY_DEG2">{{ t('telescopeAllSky') }}</template>
        <template v-else>
          θ {{ telescope.theta_deg.toFixed(1) }}° · φ {{ telescope.phi_deg.toFixed(1) }}° · Ω {{ telescope.omega_deg2 }} deg² ·
          <template v-if="telescope.slew_rem_real_s > 0">{{ t('telescopeSlew') }} {{ telescope.slew_rem_real_s.toFixed(0) }}s</template>
          <template v-else>{{ t('telescopeDwell') }} {{ (100 * telescope.eta_int).toFixed(0) }}%</template>
        </template>
      </span>
      <button v-if="telescope.omega_deg2 < FULL_SKY_DEG2" type="button" :disabled="!writable" @click="resetAllSky">{{ t('telescopeResetSky') }}</button>
    </p>
    <p v-if="!wavefronts.length">{{ t('wavefrontNone') }}</p>
    <ul v-else class="survey-sites">
      <li v-for="wf in wavefronts" :key="wf.event_id">
        <h3>{{ wf.event_id }} · {{ wf.band.toUpperCase() }}</h3>
        <p>
          <strong>{{ t(kindKey[wf.kind]) }}</strong> · SNR {{ wf.snr_current.toFixed(2) }} · σ {{ deg(wf.dir_sigma_rad) }}
          <template v-if="wf.kind === 'ranged'">
            · {{ t(`evidence_${wf.ranging_evidence}`) }} · {{ dist(wf.local_pos_vec3) }} ± {{ wf.pos_sigma_ly.toFixed(2) }} LY
          </template>
          <template v-if="(wf.kind === 'bearing' || wf.kind === 'ranged') && wf.is_decoy_verified"> · {{ t('decoyVerified') }}</template>
          <template v-if="(wf.kind === 'bearing' || wf.kind === 'ranged') && wf.ping_payload"> · "{{ wf.ping_payload }}"</template>
        </p>
        <button v-if="wf.messenger_class === 'em' && wf.kind === 'weak' && obsLevel >= 1" type="button" :disabled="!writable"
          @click="focusOn(wf.coarse_dir_vec3, wf.dir_sigma_rad)">{{ t('telescopeFocus') }}</button>
      </li>
    </ul>
  </section>
</template>
