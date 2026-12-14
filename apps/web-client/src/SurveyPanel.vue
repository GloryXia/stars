<script setup lang="ts">
import { computed } from 'vue';
import {
  SIM_SECONDS_PER_YEAR,
  LAUNCH_SURVEY,
  stellarSystemProfile,
  surveySystemDividends,
  type CatalogStar,
  type SeatViewProjection,
  type SurveySite,
} from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';

const props = defineProps<{
  exploration: NonNullable<SeatViewProjection['self.exploration']>;
  nodeId: string;
  star?: CatalogStar;
  writable: boolean;
  locale: Locale;
  t: (key: TranslationKey) => string;
}>();
const emit = defineEmits<{ analyze: [nodeId: string, site: SurveySite] }>();

const astroProfile = computed(() => (props.star ? stellarSystemProfile(props.star) : null));
const dividends = computed(() => surveySystemDividends(props.exploration.journal, props.nodeId, props.star));

const sites = computed(() => {
  const available = props.exploration.sites ?? LAUNCH_SURVEY.catalog.sites;
  const records = props.exploration.journal.filter(item => item.node_id === props.nodeId);
  // Include retired sites for which this civilization already has a journal entry.
  const ids = new Set([...available.map(site => site.id), ...records.map(record => record.site)]);
  return Array.from(ids, site => {
    const record = records.find(item => item.site === site);
    const legacy = LAUNCH_SURVEY.catalog.sites.find(item => item.id === site);
    const text = record?.edition ?? legacy?.outcomes.find(item => item.id === record?.finding);
    const name = record?.edition?.site_name ?? (record ? legacy?.name : undefined) ?? available.find(item => item.id === site)?.name;
    return {site, name:name?.[props.locale] ?? site, record, text};
  });
});
</script>

<template>
  <section class="survey" aria-labelledby="survey-title">
    <h2 id="survey-title">{{ t('surveyJournal') }} · {{ nodeId }}</h2>

    <div v-if="astroProfile" class="subblock" style="margin-bottom: 0.65rem">
      <div class="subblock-title">{{ t('surveyAstroHeading') }} · {{ astroProfile.spectral_type }}V</div>
      <p class="meta-line">
        T_eff {{ astroProfile.teff_k.toLocaleString() }} K ·
        {{ astroProfile.mass_solar }} M☉ ·
        {{ astroProfile.radius_solar }} R☉ ·
        {{ astroProfile.luminosity_solar }} L☉
      </p>
      <p class="meta-line">
        {{ t('surveyHzRange') }} {{ astroProfile.hz_inner_au }}–{{ astroProfile.hz_outer_au }} AU ·
        {{ t('surveySnowLine') }} {{ astroProfile.snow_line_au }} AU ·
        {{ t('surveyTidalLock') }} {{ astroProfile.tidal_lock_au }} AU
      </p>
      <p class="meta-line">
        <strong>{{ t(`surveyPeculiarity_${astroProfile.peculiarity}`) }}</strong>
        <template v-if="astroProfile.hz_tidally_locked"> · {{ t('surveyHzLockedTag') }}</template>
      </p>
    </div>

    <div v-if="dividends.analyzed_count > 0" class="subblock" style="margin-bottom: 0.65rem">
      <div class="subblock-title">{{ t('surveyDividendHeading') }}</div>
      <p class="meta-line">
        {{ t('surveyDividendSnr') }}:
        <strong>×{{ dividends.observatory_snr_mult.toFixed(2) }}</strong>
        (+{{ ((dividends.observatory_snr_mult - 1) * 100).toFixed(0) }}%)
      </p>
      <p v-if="dividends.has_biosignature_baseline" class="meta-line">✓ {{ t('surveyDividendBio') }}</p>
      <p v-if="dividends.has_ancient_ruin" class="meta-line">✓ {{ t('surveyDividendRuin') }}</p>
      <p v-if="dividends.has_astrometric_companion" class="meta-line">✓ {{ t('surveyDividendCompanion') }}</p>
    </div>

    <p v-if="!exploration.systems.includes(nodeId)">{{ t('surveyWaiting') }}</p>
    <ul v-else class="survey-sites">
      <li v-for="{site, name, record, text} in sites" :key="site">
        <h3>{{ name }}</h3>
        <div aria-live="polite">
          <template v-if="record">
            <strong>{{ text?.name[locale] ?? record.finding }}</strong>
            <p>{{ text?.description[locale] }}</p>
            <small>T+ {{ (record.t_analyzed_sim_s / SIM_SECONDS_PER_YEAR).toFixed(2) }} {{ t('unitYear') }}</small>
          </template>
        </div>
        <button v-if="!record" type="button" :disabled="!writable" :aria-label="t('surveyAnalyze') + ' · ' + name"
          @click="emit('analyze', nodeId, site)">{{ t('surveyAnalyze') }}</button>
      </li>
    </ul>
  </section>
</template>
